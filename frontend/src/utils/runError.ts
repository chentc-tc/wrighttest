// Playwright formats assertions for terminals. Only remove ANSI styling sequences,
// leaving normal brackets, line breaks and assertion text intact.
export function plainRunError(message: string) {
  return message.replace(/(?:\u001b\[|\u009b)[0-9;:]*m/g, '');
}
