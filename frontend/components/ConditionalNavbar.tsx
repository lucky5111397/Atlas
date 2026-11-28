'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { Navbar } from './Navbar';

export const ConditionalNavbar: React.FC = () => {
  const pathname = usePathname();

  if (pathname === '/login' || pathname === '/terminal' || pathname === '/dashboard') {
    return null;
  }

  return <Navbar />;
};
