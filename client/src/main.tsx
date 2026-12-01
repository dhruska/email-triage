import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Toaster } from 'sonner';
import '@fontsource-variable/inter';
import './index.css';
import { AppLayout } from './components/AppLayout';
import { DigestPage } from './pages/DigestPage';
import { InboxPage } from './pages/InboxPage';
import { LoginPage } from './pages/LoginPage';
import { ReaderPage } from './pages/ReaderPage';
import { RecruitersPage } from './pages/RecruitersPage';
import { SettingsPage } from './pages/SettingsPage';
import { UnsubscribePage } from './pages/UnsubscribePage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 10_000 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Toaster position="bottom-center" closeButton duration={6000} />
      <BrowserRouter>
        <Routes>
          <Route path="login" element={<LoginPage />} />
          <Route element={<AppLayout />}>
            <Route index element={<DigestPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="m/:id" element={<ReaderPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="recruiters" element={<RecruitersPage />} />
            <Route path="unsubscribe" element={<UnsubscribePage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
