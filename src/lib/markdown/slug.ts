/** Heading anchor ids, GitHub-style: "Hello, World!" → "hello-world". */
export function slugify(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
}
