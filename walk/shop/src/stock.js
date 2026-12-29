// One request to the warehouse, about 300 ms.
export const inStock = async (id, warehouse = fetch) => {
  const answer = await warehouse(`https://warehouse.fernway.example/stock/${id}`)

  return (await answer.json()).left > 0
}
