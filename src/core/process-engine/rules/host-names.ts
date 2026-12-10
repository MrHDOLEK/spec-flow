const TRAILING_DOTS = /\.+$/;

export function hostName(name: string): string {
  return name.trim().toLowerCase().replace(TRAILING_DOTS, '');
}
