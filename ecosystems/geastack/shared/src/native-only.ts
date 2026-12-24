export function nativeOnly(package_name: string, name: string) {
  throw new Error(
    `@geastack-community/${package_name} ${name} is native-only and must be lowered by @geastack-community/${package_name}/geatsc-plugin.`,
  )
}