// WKWebView backend of @geastack-community/webview for the macOS target.
//
// WebKit.framework is not on the target's link line, so it is loaded at run time
// (dlopen) and its classes are looked up by name; the headers are only used for
// declarations. Every function runs on the main thread (dispatching there when
// called from another).

#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <CoreFoundation/CoreFoundation.h>

#include <dispatch/dispatch.h>
#include <dlfcn.h>

#include <cstdint>
#include <functional>
#include <set>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <unordered_map>

#include "../include/geastack/webview/webview.h"
#include "../include/geastack/webview/bridge.h"

namespace gea::webview {
void dispatchScriptMessage(unsigned long long handle, WKScriptMessage *message);
}

@interface GeaWebViewScriptHandler : NSObject <WKScriptMessageHandler>
@property(nonatomic, assign) unsigned long long handle;
@end

@implementation GeaWebViewScriptHandler
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  gea::webview::dispatchScriptMessage(self.handle, message);
}
@end

namespace gea::webview {
namespace {

struct Instance {
  WKWebView *view = nil;
  GeaWebViewScriptHandler *scriptHandler = nil;
  std::function<void(std::string)> messageHandler;
  std::set<std::string> allowedOrigins;
};

template <typename Fn>
void runOnMain(Fn &&fn) {
  if ([NSThread isMainThread]) {
    fn();
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{ fn(); });
  }
}

bool ensureWebKit() {
  static const bool loaded = dlopen("/System/Library/Frameworks/WebKit.framework/WebKit", RTLD_LAZY) != nullptr;
  return loaded;
}

// Handle table: one strong reference per control, keyed by the number a
// generated program carries.
std::mutex &tableMutex() {
  static std::mutex mutex;
  return mutex;
}
std::unordered_map<std::uint64_t, std::shared_ptr<Instance>> &views() {
  static std::unordered_map<std::uint64_t, std::shared_ptr<Instance>> table;
  return table;
}
std::uint64_t &nextHandle() {
  static std::uint64_t next = 1;
  return next;
}

std::shared_ptr<Instance> lookup(GeaWebView self) {
  std::lock_guard<std::mutex> lock(tableMutex());
  auto found = views().find(static_cast<std::uint64_t>(self.handle));
  return found == views().end() ? nullptr : found->second;
}

std::string originOf(NSURL *url) {
  if (!url.scheme || !url.host) return {};
  NSString *scheme = url.scheme.lowercaseString;
  if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"]) return {};
  NSString *host = url.host.lowercaseString;
  // NSURL.host returns an unbracketed IPv6 literal on supported macOS
  // versions, while the shared Windows parser retains the URL brackets.
  // Canonicalize both backends to the serialized URL authority form.
  if ([host containsString:@":"] && ![host hasPrefix:@"["]) {
    host = [NSString stringWithFormat:@"[%@]", host];
  }
  NSNumber *port = url.port;
  const NSInteger number = port ? port.integerValue : ([scheme isEqualToString:@"https"] ? 443 : 80);
  NSString *authority = (number == 80 && [scheme isEqualToString:@"http"]) ||
                        (number == 443 && [scheme isEqualToString:@"https"])
      ? host : [NSString stringWithFormat:@"%@:%ld", host, (long)number];
  return [[NSString stringWithFormat:@"%@://%@", scheme, authority] UTF8String] ?: "";
}

bool isVersionOne(id value) {
  if (![value isKindOfClass:[NSNumber class]]) return false;
  CFTypeRef number = (__bridge CFTypeRef)value;
  if (CFGetTypeID(number) == CFBooleanGetTypeID()) return false;
  if (CFNumberIsFloatType((CFNumberRef)number)) return false;
  return [(NSNumber *)value longLongValue] == 1;
}

bool originAllowed(const Instance &instance, NSURL *url) {
  const std::string origin = originOf(url);
  return !origin.empty() && instance.allowedOrigins.count(origin) != 0;
}

std::string jsonText(id value) {
  if (!value || ![NSJSONSerialization isValidJSONObject:value]) {
    if (![value isKindOfClass:[NSString class]] && ![value isKindOfClass:[NSNumber class]] &&
        value != [NSNull null]) return {};
  }
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:value
                                                  options:NSJSONWritingFragmentsAllowed
                                                    error:&error];
  if (!data || error) return {};
  return std::string(static_cast<const char *>(data.bytes), data.length);
}

// 0 -> the app's own window (key, then main, then the first one);
// otherwise an NSView* supplied by the host.
NSView *resolveParent(double parentHandle) {
  if (parentHandle != 0) {
    id object = (__bridge id)reinterpret_cast<void *>(static_cast<std::uintptr_t>(parentHandle));
    return [object isKindOfClass:[NSView class]] ? (NSView *)object : nil;
  }
  NSWindow *window = NSApp.keyWindow ?: NSApp.mainWindow ?: NSApp.windows.firstObject;
  NSView *content = window.contentView;
  NSLog(@"[GeaWebView] content=%s bounds=%.0fx%.0f subviews=%lu",
        class_getName(content.class), content.bounds.size.width, content.bounds.size.height,
        (unsigned long)content.subviews.count);
  for (NSView *child in content.subviews) {
    NSLog(@"[GeaWebView] child=%@ frame=%@ bounds=%@ hidden=%d children=%lu",
          NSStringFromClass(child.class), NSStringFromRect(child.frame),
          NSStringFromRect(child.bounds), child.hidden, (unsigned long)child.subviews.count);
  }
  return content;
}

// The public API uses physical pixels with a top-left origin. AppKit view
// geometry uses points, so convert through the hosting window's backing scale.
NSRect toCocoaRect(NSView *parent, double x, double y, double width, double height) {
  CGFloat scale = parent.window ? parent.window.backingScaleFactor : 1.0;
  if (scale <= 0) scale = 1.0;

  const CGFloat pointX = x / scale;
  const CGFloat pointY = y / scale;
  const CGFloat pointWidth = width / scale;
  const CGFloat pointHeight = height / scale;
  const CGFloat cocoaY = parent.isFlipped
      ? pointY
      : parent.bounds.size.height - pointY - pointHeight;
  return NSMakeRect(pointX, cocoaY, pointWidth, pointHeight);
}

// NSURL refuses characters such as spaces, quotes and angle brackets (a data:
// URL carrying markup has all of them); escape what is not allowed and keep
// the escapes and delimiters already there.
NSURL *makeURL(const std::string &text) {
  NSString *string = [NSString stringWithUTF8String:text.c_str()];
  if (!string) return nil;
  NSURL *url = [NSURL URLWithString:string];
  if (url) return url;
  NSMutableCharacterSet *allowed = [[NSCharacterSet URLQueryAllowedCharacterSet] mutableCopy];
  [allowed formUnionWithCharacterSet:[NSCharacterSet URLPathAllowedCharacterSet]];
  [allowed addCharactersInString:@":/?#[]@!$&'()*+,;=%"];
  return [NSURL URLWithString:[string stringByAddingPercentEncodingWithAllowedCharacters:allowed]];
}

}  // namespace

void dispatchScriptMessage(unsigned long long handle, WKScriptMessage *message) {
  runOnMain([&] {
    std::shared_ptr<Instance> instance;
    {
      std::lock_guard<std::mutex> lock(tableMutex());
      auto found = views().find(static_cast<std::uint64_t>(handle));
      if (found == views().end()) return;
      instance = found->second;
    }
    if (!message) {
      NSLog(@"[GeaWebView] bridge message missing handle= %llu", handle);
      return;
    }
    const std::string sourceOrigin = originOf(message.frameInfo.request.URL);
    const bool allowed = !sourceOrigin.empty() && instance->allowedOrigins.count(sourceOrigin) != 0;
    NSLog(@"[GeaWebView] bridge message handle=%llu origin=%s allowed=%d handler=%d",
          handle, sourceOrigin.c_str(), allowed, instance->messageHandler != nullptr);
    if (!allowed) return;
    auto messageHandler = instance->messageHandler;
    if (!messageHandler) return;
    if (![message.body isKindOfClass:[NSDictionary class]]) {
      NSLog(@"[GeaWebView] bridge message rejected: body is not a dictionary");
      return;
    }
    NSDictionary *envelope = (NSDictionary *)message.body;
    NSDictionary *payload = [envelope[@"payload"] isKindOfClass:[NSDictionary class]] ? envelope[@"payload"] : nil;
    NSLog(@"[GeaWebView] bridge envelope handle=%llu version=%@ payloadType=%@",
          handle, envelope[@"version"], payload[@"type"]);
    if (!isVersionOne(envelope[@"version"]) || !envelope[@"payload"]) {
      NSLog(@"[GeaWebView] bridge envelope rejected: invalid version or missing payload");
      return;
    }
    const std::string json = jsonText(envelope);
    if (!json.empty() && json.size() <= 1024 * 1024) {
      NSLog(@"[GeaWebView] dispatching bridge callback handle=%llu", handle);
      messageHandler(json);
    }
  });
}

double GeaWebView_create(double parentHandle) {
  if (!ensureWebKit()) return 0;
  double handle = 0;
  runOnMain([&] {
    NSView *parent = resolveParent(parentHandle);
    Class configurationClass = NSClassFromString(@"WKWebViewConfiguration");
    Class viewClass = NSClassFromString(@"WKWebView");
    if (!parent || !configurationClass || !viewClass) return;

    Class contentControllerClass = NSClassFromString(@"WKUserContentController");
    Class userScriptClass = NSClassFromString(@"WKUserScript");
    if (!configurationClass || !contentControllerClass || !userScriptClass) return;
    id configuration = [[configurationClass alloc] init];
    id contentController = [[contentControllerClass alloc] init];
    GeaWebViewScriptHandler *handler = [[GeaWebViewScriptHandler alloc] init];
    handler.handle = nextHandle()++;
    [contentController addScriptMessageHandler:handler name:@"geastack"];
    NSString *scriptText = [NSString stringWithUTF8String:bridge::injectedScript];
    id userScript = [[userScriptClass alloc] initWithSource:scriptText
                                              injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                           forMainFrameOnly:NO];
    [contentController addUserScript:userScript];
    [configuration setUserContentController:contentController];
    WKWebView *view = [[viewClass alloc] initWithFrame:parent.bounds configuration:configuration];
    // Gea's host view is layer-backed; keep the native WebView above its
    // drawing surface and any subsequently-added host subviews.
    view.wantsLayer = YES;
    view.layer.zPosition = 1000.0;
    NSLog(@"[GeaWebView] create parentBounds=%.0fx%.0f frame=%.0f,%.0f %.0fx%.0f hasWindow=%d",
          parent.bounds.size.width, parent.bounds.size.height, view.frame.origin.x,
          view.frame.origin.y, view.frame.size.width, view.frame.size.height, parent.window != nil);
    // Fill the parent and follow it when it is resized, until setFrame places
    // the control explicitly.
    view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [parent addSubview:view positioned:NSWindowAbove relativeTo:nil];
    NSLog(@"[GeaWebView] after add parentSubviews=%lu hasSuperview=%d hasWindow=%d hidden=%d",
          (unsigned long)parent.subviews.count, view.superview != nil, view.window != nil, view.hidden);

    std::lock_guard<std::mutex> lock(tableMutex());
    handle = static_cast<double>(handler.handle);
    auto instance = std::make_shared<Instance>();
    instance->view = view;
    instance->scriptHandler = handler;
    views()[static_cast<std::uint64_t>(handle)] = instance;
  });
  return handle;
}

void GeaWebView_navigate(GeaWebView self, std::string url) {
  runOnMain([&] {
    std::shared_ptr<Instance> instance = lookup(self);
    WKWebView *view = instance ? instance->view : nil;
    NSURL *target = makeURL(url);
    NSLog(@"[GeaWebView] navigate handle=%.0f viewValid=%d targetValid=%d scheme=%s",
          self.handle, view != nil, target != nil, target.scheme.UTF8String ?: "(null)");
    if (view && target) {
      WKNavigation *navigation = nil;
      // WKWebView does not consistently render a raw data: request across
      // macOS versions. Decode HTML data URLs explicitly, while leaving normal
      // navigation URLs on the standard request path.
      if ([target.scheme.lowercaseString isEqualToString:@"data"]) {
        NSString *raw = [NSString stringWithUTF8String:url.c_str()];
        NSRange comma = [raw rangeOfString:@","];
        if (comma.location != NSNotFound) {
          NSString *metadata = [[raw substringToIndex:comma.location] lowercaseString];
          NSString *payload = [raw substringFromIndex:comma.location + 1];
          NSString *html = payload;
          if ([metadata containsString:@";base64"]) {
            NSData *decoded = [[NSData alloc] initWithBase64EncodedString:payload options:0];
            if (decoded) html = [[NSString alloc] initWithData:decoded encoding:NSUTF8StringEncoding];
          } else {
            html = [payload stringByRemovingPercentEncoding] ?: payload;
          }
          if (html) navigation = [view loadHTMLString:html baseURL:nil];
        }
      } else {
        navigation = [view loadRequest:[NSURLRequest requestWithURL:target]];
      }
      NSLog(@"[GeaWebView] navigationValid=%d loading=%d scheme=%s frame=%s",
            navigation != nil, view.isLoading, target.scheme.UTF8String ?: "(null)",
            NSStringFromRect(view.frame).UTF8String ?: "(null)");
    }
  });
}

void GeaWebView_setFrame(GeaWebView self, double x, double y, double width, double height) {
  runOnMain([&] {
    std::shared_ptr<Instance> instance = lookup(self);
    WKWebView *view = instance ? instance->view : nil;
    NSView *parent = view.superview;
    if (!view || !parent) return;
    view.autoresizingMask = NSViewNotSizable;
    view.frame = toCocoaRect(parent, x, y, width, height);
    view.wantsLayer = YES;
    view.layer.zPosition = 1000.0;
    [parent addSubview:view positioned:NSWindowAbove relativeTo:nil];
    NSLog(@"[GeaWebView] setFrame frame=%s bounds=%s scale=%.2f parentFlipped=%d",
          NSStringFromRect(view.frame).UTF8String ?: "(null)",
          NSStringFromRect(parent.bounds).UTF8String ?: "(null)",
          parent.window.backingScaleFactor, parent.isFlipped);
  });
}


void GeaWebView_allowOrigin(GeaWebView self, std::string origin) {
  runOnMain([&] {
    auto instance = lookup(self);
    const std::string normalized = bridge::configuredOrigin(origin);
    if (instance && !normalized.empty()) instance->allowedOrigins.insert(normalized);
  });
}

void GeaWebView_clearAllowedOrigins(GeaWebView self) {
  runOnMain([&] { auto instance = lookup(self); if (instance) instance->allowedOrigins.clear(); });
}

void GeaWebView_onMessage(GeaWebView self, std::function<void(std::string)> callback) {
  runOnMain([&] { auto instance = lookup(self); if (instance) instance->messageHandler = std::move(callback); });
}

void GeaWebView_removeMessageHandler(GeaWebView self) {
  runOnMain([&] { auto instance = lookup(self); if (instance) instance->messageHandler = nullptr; });
}

void GeaWebView_postMessage(GeaWebView self, std::string json) {
  runOnMain([&] {
    auto instance = lookup(self);
    const std::string currentOrigin = instance && instance->view ? originOf(instance->view.URL) : std::string{};
    const bool allowed = instance && instance->view && !currentOrigin.empty() &&
                         instance->allowedOrigins.count(currentOrigin) != 0;
    NSLog(@"[GeaWebView] postMessage handle=%.0f origin=%s allowed=%d",
          self.handle, currentOrigin.c_str(), allowed);
    if (!allowed || json.empty() || json.size() > 1024 * 1024) return;
    NSData *data = [NSData dataWithBytes:json.data() length:json.size()];
    NSError *error = nil;
    id value = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:&error];
    if (!value || error) return;
    NSDictionary *envelope = @{ @"version": @1, @"payload": value };
    std::string encoded = jsonText(envelope);
    if (encoded.empty() || encoded.size() > 1024 * 1024) return;
    NSString *literal = [[NSString alloc] initWithBytes:encoded.data() length:encoded.size() encoding:NSUTF8StringEncoding];
    NSString *source = [NSString stringWithFormat:@"window.__geaReceiveMessage(%@);", literal];
    [instance->view evaluateJavaScript:source completionHandler:nil];
  });
}

void GeaWebView_destroy(GeaWebView self) {
  runOnMain([&] {
    WKWebView *view = nil;
    {
      std::lock_guard<std::mutex> lock(tableMutex());
      auto found = views().find(static_cast<std::uint64_t>(self.handle));
      if (found == views().end()) return;
      auto instance = found->second;
      view = instance->view;
      [view.configuration.userContentController removeScriptMessageHandlerForName:@"geastack"];
      instance->messageHandler = nullptr;
      instance->scriptHandler = nil;
      views().erase(found);
    }
    [view stopLoading];
    [view removeFromSuperview];
  });
}

}  // namespace gea::webview
