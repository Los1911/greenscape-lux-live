import React from 'react';

// Homepage blueprint background, shared by homepage and linked lane pages.
// Deterministic faint emerald ovals on black; decorative only.
const SHAPES = [
  [4,6,120,82,0,4.2],[78,4,150,96,.7,5],[58,16,92,140,1.2,3.6],[12,24,76,118,.3,4.8],
  [86,28,118,76,1.6,4.4],[34,34,64,96,.9,3.2],[66,42,132,88,.2,5],[6,48,104,72,1.4,4],
  [44,54,78,126,.6,4.6],[82,58,96,142,1.1,3.8],[22,64,142,90,.4,5],[56,70,70,104,1.8,3.4],
  [90,76,112,80,.8,4.2],[10,82,88,132,1.3,4.9],[38,86,126,84,.1,3.7],[70,90,82,118,1.5,4.5],
  [26,12,58,88,1.9,3.1],[48,24,108,68,.5,4.1],[94,46,64,98,1,3.5],[16,38,62,84,1.7,4.7],
] as const;

const AnimatedBackground: React.FC = () => (
  <div aria-hidden="true" className="fixed inset-0 z-0 pointer-events-none overflow-hidden" style={{height:'100svh',minHeight:'100vh'}}>
    <div className="absolute inset-0">
      {SHAPES.map(([left,top,width,height,delay,duration],i)=>(
        <div key={i} className="absolute rounded-[100%] bg-emerald-500/10 motion-safe:animate-pulse" style={{left:`${left}%`,top:`${top}%`,width:`${width}px`,height:`${height}px`,animationDelay:`${delay}s`,animationDuration:`${duration}s`}} />
      ))}
    </div>
    <div className="absolute inset-0 bg-gradient-to-br from-emerald-900/5 via-transparent to-emerald-800/5" />
  </div>
);
export default AnimatedBackground;
