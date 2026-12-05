export const socketEndpoint = (path: string): string => (/^[A-Za-z]:|\\/.test(path) ? `\\\\.\\pipe\\${path}` : path)
