(() => {

  const fragment = new URLSearchParams(location.hash.slice(1));
  const entry = Object.freeze({
    credential: fragment.get('token') || '',
    code: fragment.get('code') || '',
  });
  if (location.search || location.hash) history.replaceState(null, '', location.pathname);
  window.takePhoneAlertEntry = () => {
    delete window.takePhoneAlertEntry;
    return entry;
  };
})();
