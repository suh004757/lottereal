import { getSupabaseClient } from './config/supabaseConfig.js';
import { getCurrentSessionUser, signOutAdmin } from './services/authService.js';
import { mountAlertRecipients } from './adminAlertRecipients.mjs';
import { mountAdminNav } from './adminNav.mjs';

async function rpc(name, params) {
  const client = getSupabaseClient();
  if (!client) throw new Error('backend unavailable');
  const { data, error } = await client.rpc(name, params);
  if (error) throw error;
  return data;
}

async function boot() {
  const user = await getCurrentSessionUser();
  if (user?.app_metadata?.role !== 'admin') {
    if (user) await signOutAdmin();
    location.replace('login.html');
    return;
  }
  mountAdminNav(document.querySelector('[data-admin-navigation]'), {
    async onLogout() {
      await signOutAdmin();
      location.replace('login.html');
    },
  });
  mountAlertRecipients(document, {
    list: () => rpc('admin_alert_list'),
    invite: (name, label = null) => rpc('admin_alert_invite', { p_name: name, p_label: label }),
    stop: label => rpc('admin_alert_stop', { p_label: label }),
  });
}

boot().catch(() => location.replace('login.html'));
