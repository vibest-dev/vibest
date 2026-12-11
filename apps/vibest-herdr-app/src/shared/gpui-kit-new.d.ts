import "gpui-kit"

declare module "gpui-kit" {
  interface Context {
    "new"(Class: ViewClass, props?: import("gpui-shell").Props): Entity
  }
}
