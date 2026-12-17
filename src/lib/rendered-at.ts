/** When the server made this page (passed to FreshOnReturn, which reloads a page reopened from the browser's kept copy) */
export function renderedAt(): number {
  return Date.now();
}
