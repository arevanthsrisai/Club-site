"use client";

import { useEffect, useRef, useState } from 'react';

// Share the SVG geometry across slider updates; only the probe and labels change.
const surface = (<>
    <defs>
        <linearGradient id="signal"><stop stopColor="#4ccfff"/><stop offset=".52" stopColor="#819cff"/><stop offset="1" stopColor="#d5a6ff"/></linearGradient>
        <pattern id="grid" width="42" height="42" x="8" y="8" patternUnits="userSpaceOnUse"><path d="M42 0H0V42" stroke="#92baff" strokeOpacity=".18"/></pattern>
        <path id="ramp" d="M50 260H260L470 50"/>
    </defs>
    <rect x="8" y="8" width="504" height="336" fill="url(#grid)"/>
    <path d="M8 260H512 M260 8V344" stroke="#94b4ed" strokeOpacity=".45" strokeDasharray="2 5"/>
    <g stroke="url(#signal)" className="fan">
        {Array.from({length:25}, (_,i) => <use key={i} href="#ramp" transform={`translate(${(i-12)*4} ${(i-12)*5})`} opacity={.12 + .38*(1-Math.abs(i-12)/12)}/>)}
    </g>
    <use href="#ramp" stroke="url(#signal)" strokeWidth="7" opacity=".3"/>
    <use href="#ramp" stroke="#eef8ff" strokeWidth="2.5"/>
</>);

// A movable point on the actual piecewise-linear ReLU function. The wire surface
// is static artwork; only its two light layers and the probe change position.
export default function Activation() {
    const [input, setInput] = useState(2);
    const figure = useRef<HTMLElement>(null);
    useEffect(() => {
        if (!('IntersectionObserver' in window)) return;
        const node = figure.current!;
        const view = new IntersectionObserver(([entry]) => node.toggleAttribute('data-visible', entry.isIntersecting));
        view.observe(node);
        return () => view.disconnect();
    }, []);
    const output = Math.max(0, input);
    return <figure ref={figure} className="activation" aria-label="Explore the ReLU function">
        <svg viewBox="0 0 520 350" aria-hidden="true" fill="none">
            {surface}
            <g className="probe" style={{transform:`translate(${260+input*42}px, ${260-output*42}px)`}}>
                <circle r="21" fill="#8bdcff" opacity=".14"/><circle r="11" stroke="#c6ebff"/><circle r="5" fill="white"/>
            </g>
            <text x="39" y="58" fill="#c7d9fa" fontSize="17" fontFamily="monospace">f(x) = max(0, x)</text>
        </svg>
        <figcaption><label htmlFor="signal-input">x = {input.toFixed(1)}</label>
            <input id="signal-input" aria-label="ReLU input" type="range" min="-5" max="5" step="0.1" value={input} onChange={e=>setInput(e.currentTarget.valueAsNumber)}/>
            <output htmlFor="signal-input">f(x) = {output.toFixed(1)}</output>
        </figcaption>
    </figure>;
}
