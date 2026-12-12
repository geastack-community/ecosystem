#pragma once
// Compile-only stand-in for the Promise type supplied by the Gea runtime.
#include <exception>
#include <string>
#include <utility>

namespace gea {
template <typename T>
class Promise {
 public:
  void resolve(const T&) {}
  void resolve(T&&) {}
  void reject(std::exception_ptr) {}
};
}  // namespace gea
