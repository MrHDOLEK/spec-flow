const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export function isLocalHost(host: string): boolean {
  return LOCAL_HOSTS.has(host);
}

export function urlHost(url: string): string {
  const host = new URL(url).hostname;
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

export function notLocal(host: string, place = 'serve.host'): string {
  return `${place} ${host} is not local. spec-run serve listens on 127.0.0.1 only. From another machine, use an SSH tunnel to it`;
}

export function serverUrl(host: string, port: number): string {
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}
