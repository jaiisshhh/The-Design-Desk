import { createBrowserRouter, RouterProvider } from 'react-router';
import { PreferencesProvider } from './context/PreferencesContext.jsx';
import { ProgressProvider } from './context/ProgressContext.jsx';
import { UiProvider } from './context/UiContext.jsx';
import { AppShell, ShellFallback } from './components/layout/AppShell.jsx';
import { RouteError } from './pages/NotFound.jsx';
import { pageRoutes } from './routes.jsx';

const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    // Shown only on the very first load, while the first page's code arrives.
    HydrateFallback: ShellFallback,
    children: pageRoutes,
  },
]);

export default function App() {
  return (
    <PreferencesProvider>
      <ProgressProvider>
        <UiProvider>
          <RouterProvider router={router} />
        </UiProvider>
      </ProgressProvider>
    </PreferencesProvider>
  );
}
