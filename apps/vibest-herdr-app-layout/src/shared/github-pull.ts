export const githubPull = (url: string) => {
  const match = /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(url)

  return match ? { repository: match[1].toLowerCase(), number: match[2] } : null
}
