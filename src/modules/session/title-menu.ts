/** Title-menu folder action wording tracks whether this chat already has a bound folder. */
export function titleMenuBindLabel(hasFolder: boolean): string {
  return hasFolder ? 'Bind to other folder?' : 'Bind folder…'
}
