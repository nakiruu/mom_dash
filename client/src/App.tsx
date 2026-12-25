import { useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import TopNavBar from './components/TopNavBar';
import SwipeDeck from './components/SwipeDeck';
import CalendarSplitPage from './pages/CalendarSplitPage';
import CardsPage from './pages/CardsPage';
import MealiePage from './pages/MealiePage';
import AdminPage from './pages/AdminPage';

const PAGE_LABELS = ['Calendar', 'Cards', 'Mealie'];

function KioskLayout() {
  const [activePage, setActivePage] = useState(0);

  const handleSelectPage = (index: number) => {
    const lastIndex = PAGE_LABELS.length - 1;
    setActivePage(Math.max(0, Math.min(lastIndex, index)));
  };

  return (
    <div className="relative flex h-dvh w-screen flex-col overflow-hidden text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: "url('/images/scenic-panel.jpg')" }}
      />
      <TopNavBar
        activePage={activePage}
        onSelectPage={handleSelectPage}
        pageLabels={PAGE_LABELS}
      />
      <SwipeDeck activeIndex={activePage} onIndexChange={handleSelectPage}>
        <CalendarSplitPage />
        <CardsPage />
        <MealiePage />
      </SwipeDeck>
    </div>
  );
}

export default function App() {
  return (
    <div className="h-full w-full overflow-hidden">
      <Routes>
        <Route path="/" element={<KioskLayout />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}
