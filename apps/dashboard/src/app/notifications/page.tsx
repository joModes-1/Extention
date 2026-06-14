'use client';

import { Bell } from 'lucide-react';

// D-14: Replaced "Coming soon" stub with a proper empty-state page.
// When the notifications API is implemented, fetch from /api/v1/notifications
// here and render the list instead of the empty-state.
export default function NotificationsPage() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-foreground">Notifications</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Alerts about your validations, plan changes, and account activity.
      </p>

      <div className="mt-6 rounded-2xl border border-border bg-background p-12 flex flex-col items-center justify-center text-center">
        <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-4">
          <Bell className="w-6 h-6 text-muted-foreground" />
        </div>
        <p className="text-sm font-medium text-foreground">No notifications</p>
        <p className="mt-1 text-xs text-muted-foreground">
          You&apos;re all caught up. Notifications will appear here when there is activity on your account.
        </p>
      </div>
    </div>
  );
}
