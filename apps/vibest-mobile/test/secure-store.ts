const items = new Map<string, string>()

export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 6

export const getItemAsync = async (key: string): Promise<string | null> => items.get(key) ?? null

export const setItemAsync = async (key: string, value: string): Promise<void> => {
  items.set(key, value)
}

export const deleteItemAsync = async (key: string): Promise<void> => {
  items.delete(key)
}
