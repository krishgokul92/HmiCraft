/** What Claude remembers about the user (11 § 11.9): app settings on this computer, not the project. */
const KEY = 'hmicraft.claudeNotes';

export const userNotes = {
  read(): string {
    try {
      return localStorage.getItem(KEY) ?? '';
    } catch {
      return '';
    }
  },
  write(text: string): void {
    if (text.trim() === '') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, text);
  },
};
