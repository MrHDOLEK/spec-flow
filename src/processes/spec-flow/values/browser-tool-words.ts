import { BROWSER_SERVER_NAME, type UrlRefusalTexts } from '../../../core/process-engine/values/index.ts';

export const BROWSER_TOOL_PREFIX = `mcp__${BROWSER_SERVER_NAME}__`;

export const BROWSER_URL_REFUSALS: UrlRefusalTexts = {
  unreadable: (address) => `a URL the browser cannot read: ${address}`,
  scheme: (protocol) => `a scheme the browser may not open: ${protocol}`,
  unlisted: (host) => `a host and port the profile's browser.hosts does not list: ${host}`,
};
