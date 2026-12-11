import { lazy } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { PreferencesProvider } from './context/PreferencesContext.jsx';
import { ProgressProvider } from './context/ProgressContext.jsx';
import { UiProvider } from './context/UiContext.jsx';
import { AppShell } from './components/layout/AppShell.jsx';
import NotFound, { RouteError } from './pages/NotFound.jsx';

const page = (loader) => lazy(loader);
const Home = page(() => import('./pages/Home.jsx'));
const Roadmap = page(() => import('./pages/Roadmap.jsx'));
const Paths = page(() => import('./pages/Paths.jsx'));
const PathDetail = page(() => import('./pages/PathDetail.jsx'));
const Learn = page(() => import('./pages/Learn.jsx'));
const ModulePage = page(() => import('./pages/ModulePage.jsx'));
const Lesson = page(() => import('./pages/Lesson.jsx'));
const Interview = page(() => import('./pages/Interview.jsx'));
const Problem = page(() => import('./pages/Problem.jsx'));
const Ood = page(() => import('./pages/Ood.jsx'));
const OodProblem = page(() => import('./pages/OodProblem.jsx'));
const Resources = page(() => import('./pages/Resources.jsx'));
const Revision = page(() => import('./pages/Revision.jsx'));
const Flashcards = page(() => import('./pages/Flashcards.jsx'));
const Bookmarks = page(() => import('./pages/Bookmarks.jsx'));
const Dashboard = page(() => import('./pages/Dashboard.jsx'));
const Toolkit = page(() => import('./pages/Toolkit.jsx'));
const Planner = page(() => import('./pages/Planner.jsx'));
const Settings = page(() => import('./pages/Settings.jsx'));
const Account = page(() => import('./pages/Account.jsx'));
const About = page(() => import('./pages/About.jsx'));
const Doc = page(() => import('./pages/Doc.jsx'));
const Coverage = page(() => import('./pages/Coverage.jsx'));
const Mock = page(() => import('./pages/Mock.jsx'));
const Review = page(() => import('./pages/Review.jsx'));
const Estimation = page(() => import('./pages/Estimation.jsx'));
const Notebook = page(() => import('./pages/Notebook.jsx'));
const CheatSheet = page(() => import('./pages/CheatSheet.jsx'));
const PrintModule = page(() => import('./pages/PrintModule.jsx'));
const Practice = page(() => import('./pages/Practice.jsx'));


const showCoverage = import.meta.env.DEV || import.meta.env.VITE_ENABLE_COVERAGE_PAGE === 'true';

const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Home /> },
      { path: 'roadmap', element: <Roadmap /> },
      { path: 'paths', element: <Paths /> },
      { path: 'paths/:pathId', element: <PathDetail /> },
      { path: 'learn', element: <Learn /> },
      { path: 'learn/:moduleSlug', element: <ModulePage /> },
      { path: 'learn/:moduleSlug/:lessonSlug', element: <Lesson /> },
      { path: 'interview', element: <Interview /> },
      { path: 'interview/:slug', element: <Problem /> },
      { path: 'interview/:slug/practice', element: <Problem practice /> },
      { path: 'ood', element: <Ood /> },
      { path: 'ood/:slug', element: <OodProblem /> },
      { path: 'resources', element: <Resources /> },
      { path: 'revision', element: <Revision /> },
      { path: 'flashcards', element: <Flashcards /> },
      { path: 'bookmarks', element: <Bookmarks /> },
      { path: 'dashboard', element: <Dashboard /> },
      { path: 'toolkit', element: <Toolkit /> },
      { path: 'toolkit/:toolId', element: <Toolkit /> },
      { path: 'planner', element: <Planner /> },
      { path: 'practice', element: <Practice /> },
      { path: 'practice/estimation', element: <Estimation /> },
      { path: 'review', element: <Review /> },
      { path: 'mock', element: <Mock /> },
      { path: 'mock/:mockId', element: <Mock /> },
      { path: 'notebook', element: <Notebook /> },
      { path: 'cheatsheet', element: <CheatSheet /> },
      { path: 'print/module/:moduleSlug', element: <PrintModule /> },
      { path: 'settings', element: <Settings /> },
      { path: 'account', element: <Account /> },
      { path: 'about', element: <About /> },
      { path: 'docs/:docId', element: <Doc /> },
      ...(showCoverage ? [{ path: 'dev/coverage', element: <Coverage /> }] : []),
      { path: '*', element: <NotFound /> },
    ],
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
