'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { Navbar } from './Navbar';

export const ConditionalNavbar: React.FC = () => {
  const pathname = usePathname();

  if (pathname === '/login') {
    return null;
  }

  return <Navbar />;
};
