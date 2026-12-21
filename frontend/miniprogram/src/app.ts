import { refreshSession } from './services/auth'

App({
  onLaunch() {
    // Load anonymous/current session metadata without blocking initial public rendering.
    void refreshSession().catch(() => {
      // Public screens remain usable even if session probe fails temporarily.
    })
  },
})
