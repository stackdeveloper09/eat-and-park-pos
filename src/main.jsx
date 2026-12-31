import "./recover";
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import ErrorBoundary from './ErrorBoundary.jsx'

const App = lazy(() => import('./App.jsx'))
const StaffApp = lazy(() => import('./StaffApp.jsx'))
const AttendanceApp = lazy(() => import('./AttendanceApp.jsx'))
const DeliveryApp = lazy(() => import('./DeliveryApp.jsx'))
const VendorPortal = lazy(() => import('./VendorPortal.jsx'))
const QRGenerator = lazy(() => import('./QRGenerator.jsx'))
const PublicMenuRoute = lazy(() => import('./PublicMenuRoute.jsx'))
const PublicBillView = lazy(() => import('./components/PublicBillView.jsx'))

function RouteLoadingFallback() {
  return (
    <div role="status" aria-label="Loading screen" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#fff", colorScheme: "light" }}>
      <style>{"@keyframes route-spinner { to { transform: rotate(360deg); } }"}</style>
      <span style={{ width: 30, height: 30, border: "3px solid #FFF3EA", borderTopColor: "#C2410C", borderRadius: "50%", animation: "route-spinner 0.8s linear infinite" }} />
    </div>
  )
}

const path = window.location.pathname.replace(/\/+$/, '') || '/';
const isPublicMenuUrl = path === '/menu';
const isAttendanceUrl = path === '/attendance' || path.startsWith('/attendance/');
const isStaffUrl = path === '/staff' || path.startsWith('/staff/');
const isDeliveryUrl = path === '/delivery' || path.startsWith('/delivery/');
const isQrUrl = new URLSearchParams(window.location.search).get("view") === "qr";
const publicBillMatch = path.match(/^\/bill\/([^/]+)$/);
const publicBillId = publicBillMatch ? decodeURIComponent(publicBillMatch[1]) : "";
const isVendorUrl = path === '/vendor' || path.startsWith('/vendor/')
  || new URLSearchParams(window.location.search).get("view") === "vendor";

const routeName = publicBillId ? "bill" : isPublicMenuUrl ? "menu" : isAttendanceUrl ? "attendance" : isStaffUrl ? "staff" : isDeliveryUrl ? "delivery" : isQrUrl ? "qr" : isVendorUrl ? "vendor" : "main";

// Capture beforeinstallprompt before lazy-loaded App.jsx / Firebase finishes loading
if (typeof window !== "undefined" && routeName === "main") {
  window.__epDeferredInstallPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    window.__epDeferredInstallPrompt = e;
    window.dispatchEvent(new Event("ep-install-prompt-ready"));
  });
  window.addEventListener("appinstalled", () => {
    window.__epDeferredInstallPrompt = null;
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary key={routeName}>
      <Suspense fallback={<RouteLoadingFallback />}>
        {publicBillId ? <PublicBillView billId={publicBillId} /> : isPublicMenuUrl ? <PublicMenuRoute /> : isAttendanceUrl ? <AttendanceApp /> : isStaffUrl ? <StaffApp /> : isDeliveryUrl ? <DeliveryApp /> : isVendorUrl ? <VendorPortal /> : isQrUrl ? <QRGenerator /> : <App />}
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
)
