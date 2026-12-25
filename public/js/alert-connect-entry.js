// Runs before page resources; the OAuth callback itself already reached the host.
(() => {
  const query = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (location.search || location.hash) history.replaceState(null, '', location.pathname);
  window.takeAlertConnectEntry = () => {
    delete window.takeAlertConnectEntry;
    return {
      code: query.get('code') || '', state: query.get('state') || '',
      error: query.get('error') || '', invite: fragment.get('invite') || '',
    };
  };
})();
