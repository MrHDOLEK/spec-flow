export type UrlRefusalTexts = {
  unreadable(address: string): string;
  scheme(protocol: string): string;
  unlisted(host: string): string;
  notPublic(host: string): string;
};
