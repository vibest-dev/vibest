export const plants = [
  { id: "boston-fern", name: "Boston fern", cents: 1890 },
  { id: "snake-plant", name: "Snake plant", cents: 2450 },
  { id: "peace-lily", name: "Peace lily", cents: 2190 },
  { id: "string-of-pearls", name: "String of pearls", cents: 1590 },
]

export const plant = (id) => plants.find((p) => p.id === id)
