import React from 'react';
import { cn } from '@/lib/utils';

export interface OrbitingCirclesProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  children?: React.ReactNode;
  reverse?: boolean;
  duration?: number;
  delay?: number;
  radius?: number;
  path?: boolean;
  pathColor?: string;
  pathDashed?: boolean;
  iconSize?: number;
  speed?: number;
}

export function OrbitingCircles({
  className,
  children,
  reverse = false,
  duration = 20,
  radius = 160,
  path = true,
  pathColor = 'rgba(20, 22, 20, 0.18)',
  pathDashed = false,
  iconSize = 36,
  speed = 1,
  ...props
}: OrbitingCirclesProps) {
  const calculatedDuration = Math.max(1, duration / speed);
  const count = React.Children.count(children) || 1;

  return (
    <>
      {path && (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          version="1.1"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 w-full h-full"
        >
          <circle
            cx="50%"
            cy="50%"
            r={radius}
            fill="none"
            stroke={pathColor}
            strokeWidth="1.5"
            strokeDasharray={pathDashed ? '5 5' : undefined}
          />
        </svg>
      )}
      {React.Children.map(children, (child, index) => {
        const angleFraction = index / count;
        const negativeDelay = -(angleFraction * calculatedDuration);

        return (
          <div
            style={
              {
                '--orbit-radius': `${radius}px`,
                top: '50%',
                left: '50%',
                marginTop: `${-iconSize / 2}px`,
                marginLeft: `${-iconSize / 2}px`,
                width: `${iconSize}px`,
                height: `${iconSize}px`,
                animationName: 'orbit',
                animationDuration: `${calculatedDuration}s`,
                animationDelay: `${negativeDelay}s`,
                animationTimingFunction: 'linear',
                animationIterationCount: 'infinite',
                animationDirection: reverse ? 'reverse' : 'normal'
              } as React.CSSProperties
            }
            className={cn(
              'animate-orbit absolute z-10 flex transform-gpu items-center justify-center rounded-full',
              className
            )}
            {...props}
          >
            {child}
          </div>
        );
      })}
    </>
  );
}
