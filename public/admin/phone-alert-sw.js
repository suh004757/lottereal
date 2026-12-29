const ROUTES = Object.freeze({
  requests: '/admin/dashboard.html#pf-requests',
  members: '/admin/dashboard.html',
  intros: '/admin/dashboard.html#match-intros',
  listings: '/admin/dashboard.html#listing-requests',
  seeks: '/admin/dashboard.html#seek-requests',
  officeJoins: '/admin/dashboard.html#office-joins',
  inquiries: '/admin/dashboard.html#site-inquiries',
  withdrawals: '/admin/dashboard.html#member-withdrawals',
  feedback: '/admin/dashboard.html#site-feedback',
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { payload = {}; }
  const route = Object.hasOwn(ROUTES, payload.route) ? payload.route : 'members';
  // Keep every notification separate; one that replaces an unread one makes no sound.
  event.waitUntil(self.registration.showNotification(
    String(payload.title || '롯데부동산 알림'),
    { body: route === 'feedback' ? '' : String(payload.body || '새 업무를 확인해 주세요.'), data: { route }, icon: '/img/phone-alert-192.png' },
  ));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = event.notification.data?.route;
  const path = Object.hasOwn(ROUTES, route) ? ROUTES[route] : ROUTES.members;
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const dashboard = windows.find(client => client.url === target);
    if (dashboard) return dashboard.focus();
    return clients.openWindow(target);
  }));
});
