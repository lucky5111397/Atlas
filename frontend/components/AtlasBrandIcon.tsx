'use client';

import React from 'react';
import { SiAircall } from 'react-icons/si';

interface AtlasBrandIconProps {
  sizeClass?: string;
}

export const AtlasBrandIcon: React.FC<AtlasBrandIconProps> = ({
  sizeClass = 'w-8 h-8'
}) => (
  <span className={`relative inline-flex items-center justify-center shrink-0 ${sizeClass}`}>
    <span aria-hidden="true" className="absolute inset-[18%] rounded-md bg-white" />
    <SiAircall aria-hidden="true" className="relative w-full h-full text-[#121412]" />
  </span>
);
