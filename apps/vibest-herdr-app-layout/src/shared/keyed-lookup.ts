export interface LookupEntry<T> {
  readonly loading: boolean
  readonly value: T | null
}

export class KeyedLookup<T> {
  private readonly entries = new Map<string, LookupEntry<T>>()

  peek(key: string): LookupEntry<T> | undefined {
    return this.entries.get(key)
  }

  forget(key: string): void {
    this.entries.delete(key)
  }

  read(key: string, start: (finish: (value: T | null) => void) => void): LookupEntry<T> {
    const known = this.entries.get(key)

    if (known !== undefined) return known

    const pending: LookupEntry<T> = { loading: true, value: null }

    this.entries.set(key, pending)
    start((value) => {
      if (this.entries.get(key) !== pending) return

      this.entries.set(key, { loading: false, value })
    })

    return pending
  }
}
