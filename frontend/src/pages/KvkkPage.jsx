import React from 'react';
import KvkkNotice from '../components/KvkkNotice.jsx';

export default function KvkkPage() {
  return (
    <div className="min-h-screen bg-app text-ink p-6">
      <div className="max-w-2xl w-full mx-auto bg-card border border-line rounded-3xl p-6 shadow-sm space-y-4">
        <h1 className="text-lg font-extrabold text-ink">Kişisel verilerin işlenmesine ilişkin aydınlatma metni</h1>
        <KvkkNotice />
      </div>
    </div>
  );
}
