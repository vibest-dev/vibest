export class RowSelection<Row> {
  rows: readonly Row[] = []
  index = 0

  constructor(
    readonly keyOf: (row: Row) => string,
    readonly takes: (row: Row) => boolean = () => true,
  ) {}

  get row(): Row | undefined {
    return this.rows[this.index]
  }

  follow(rows: readonly Row[]): void {
    if (rows === this.rows) return

    const key = this.row && this.keyOf(this.row)

    this.rows = rows

    const kept = key === undefined ? -1 : rows.findIndex((row) => this.keyOf(row) === key)

    if (kept < 0) this.index = 0

    this.select(Math.max(kept, 0))
  }

  restart(): void {
    this.rows = []
  }

  select(index: number): void {
    const wanted = Math.max(0, Math.min(index, this.rows.length - 1))
    const step = wanted < this.index ? -1 : 1

    for (let at = wanted; at >= 0 && at < this.rows.length; at += step) {
      if (this.takes(this.rows[at]!)) {
        this.index = at

        return
      }
    }
  }

  pick(key: string): Row | undefined {
    const index = this.rows.findIndex((row) => this.keyOf(row) === key && this.takes(row))

    if (index >= 0) this.index = index

    return this.rows[index]
  }
}
