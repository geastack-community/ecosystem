// WKWebView backend of @geastack-community/webview for the macOS target.
//
// WebKit.framework is not on the target's link line, so it is loaded at run time
// (dlopen) and its classes are looked up by name; the headers are only used for
// declarations. Every function runs on the main thread (dispatching there when
// called from another).

#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

#include <dispatch/dispatch.h>
#include <dlfcn.h>

#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>

#include "../include/geastack/webview/webview.h"

namespace gea::webview {
namespace {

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
std::unordered_map<std::uint64_t, WKWebView *> &views() {
  static std::unordered_map<std::uint64_t, WKWebView *> table;
  return table;
}
std::uint64_t &nextHandle() {
  static std::uint64_t next = 1;
  return next;
}

WKWebView *lookup(GeaWebView self) {
  std::lock_guard<std::mutex> lock(tableMutex());
  auto found = views().find(static_cast<std::uint64_t>(self.handle));
  return found == views().end() ? nil : found->second;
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

double GeaWebView_create(double parentHandle) {
  if (!ensureWebKit()) return 0;
  double handle = 0;
  runOnMain([&] {
    NSView *parent = resolveParent(parentHandle);
    Class configurationClass = NSClassFromString(@"WKWebViewConfiguration");
    Class viewClass = NSClassFromString(@"WKWebView");
    if (!parent || !configurationClass || !viewClass) return;

    WKWebViewConfiguration *configuration = [[configurationClass alloc] init];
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
    handle = static_cast<double>(nextHandle()++);
    views()[static_cast<std::uint64_t>(handle)] = view;
  });
  return handle;
}

void GeaWebView_navigate(GeaWebView self, std::string url) {
  runOnMain([&] {
    WKWebView *view = lookup(self);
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
    WKWebView *view = lookup(self);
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

void GeaWebView_destroy(GeaWebView self) {
  runOnMain([&] {
    WKWebView *view = nil;
    {
      std::lock_guard<std::mutex> lock(tableMutex());
      auto found = views().find(static_cast<std::uint64_t>(self.handle));
      if (found == views().end()) return;
      view = found->second;
      views().erase(found);
    }
    [view stopLoading];
    [view removeFromSuperview];
  });
}

}  // namespace gea::webview
