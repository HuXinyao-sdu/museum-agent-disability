export function request(endpoint, options) {
  return fetch('/api/v1/' + endpoint, options);
}
