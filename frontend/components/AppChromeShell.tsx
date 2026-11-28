'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { ConditionalNavbar } from './ConditionalNavbar';
import { ConditionalFooter } from './ConditionalFooter';

export const AppChromeShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const pathname = usePathname();
  const isHomePage = pathname === '/';
  const isLoginPage = pathname === '/login';
  const isTerminalRoute = pathname === '/terminal' || pathname === '/dashboard';

  return (
    <>
      <ConditionalNavbar />

      {isTerminalRoute ? (
        <main className="flex-1 w-full min-h-0 flex flex-col relative">{children}</main>
      ) : isHomePage || isLoginPage ? (
        <main className="flex-1 w-full relative">{children}</main>
      ) : (
        <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-24 pb-12 relative z-10">
          {children}
        </main>
      )}

      {!isHomePage && !isTerminalRoute && <ConditionalFooter />}
    </>
  );
};
