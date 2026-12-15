declare module "virtual:docs" {
  export interface Heading {
    readonly level: number
    readonly id: string
    readonly text: string
  }

  export interface Doc {
    readonly title: string
    readonly html: string
    readonly headings: readonly Heading[]
  }

  export interface Page {
    readonly section: string
    readonly page: string
    readonly title: string
    readonly load: () => Promise<{ readonly default: Doc }>
  }

  export const sections: readonly { readonly title: string; readonly pages: readonly Page[] }[]
}
