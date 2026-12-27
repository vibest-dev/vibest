export class RowSelection<Row> {
  rows: readonly Row[] = []
  index = 0

  constructor(readonly keyOf: (row: Row) => string) {}

  get row(): Row | undefined {
    return this.rows[this.index]
  }

  follow(rows: readonly Row[]): void {
    if (rows === this.rows) return

    const key = this.row && this.keyOf(this.row)

    this.rows = rows
    this.select(key === undefined ? 0 : rows.findIndex((row) => this.keyOf(row) === key))
  }

  select(index: number): void {
    this.index = Math.max(0, Math.min(index, this.rows.length - 1))
  }

  pick(key: string): Row | undefined {
    const index = this.rows.findIndex((row) => this.keyOf(row) === key)

    if (index >= 0) this.index = index

    return this.rows[index]
  }
}
