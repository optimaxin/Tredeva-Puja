import type { ReactElement } from "react";
import type { PujaMotif } from "./puja-types";
import { a11yProps, r2, type ArtProps } from "@/components/art/art";

/**
 * Custom line illustrations for the puja pages: one scene per ceremony, drawn as gold
 * strokes on whatever surface they sit on (never a stock photo). 400x300 viewBox, focal
 * object centred. Colour comes from `currentColor`, so set `text-gold` on the parent.
 */
export interface PujaSceneProps extends ArtProps {
  motif: PujaMotif;
}

const FILL = 0.12;

function leaf(len: number, w: number) {
  return `M0 0C${-w} ${-len * 0.35} ${-w * 0.6} ${-len * 0.8} 0 ${-len}C${w * 0.6} ${-len * 0.8} ${w} ${-len * 0.35} 0 0Z`;
}

function Kalash() {
  const leaves = [-54, -27, 0, 27, 54];
  return (
    <>
      <path
        d="M150 252C100 222 90 152 128 96C142 150 150 200 150 252Z"
        fill="currentColor"
        fillOpacity={FILL}
      />
      <path d="M150 252C138 200 132 150 128 96" opacity={0.5} />
      <path
        d="M250 252C300 222 310 152 272 96C258 150 250 200 250 252Z"
        fill="currentColor"
        fillOpacity={FILL}
      />
      <path d="M250 252C262 200 268 150 272 96" opacity={0.5} />
      {leaves.map((a) => (
        <path
          key={a}
          d={leaf(a === 0 ? 76 : 64, 13)}
          transform={`translate(200 142) rotate(${a})`}
          fill="currentColor"
          fillOpacity={FILL + 0.04}
        />
      ))}
      <circle cx="200" cy="114" r="21" fill="currentColor" fillOpacity={0.22} />
      <circle cx="193" cy="110" r="2" fill="currentColor" stroke="none" />
      <circle cx="207" cy="110" r="2" fill="currentColor" stroke="none" />
      <circle cx="200" cy="120" r="2" fill="currentColor" stroke="none" />
      <path d="M196 94c2-8 6-8 8 0" />
      <path
        d="M168 146H232C246 146 252 156 252 176C252 214 232 252 200 252C168 252 148 214 148 176C148 156 154 146 168 146Z"
        fill="currentColor"
        fillOpacity={0.1}
      />
      <path d="M160 160H240" opacity={0.7} />
      <path d="M152 196C176 208 224 208 248 196" opacity={0.7} />
      {[176, 192, 208, 224].map((x) => (
        <circle
          key={x}
          cx={x}
          cy="182"
          r="2.4"
          fill="currentColor"
          stroke="none"
          opacity={0.8}
        />
      ))}
      <path d="M96 258H304" opacity={0.6} />
      <path d="M298 258q12 12 28 0z" fill="currentColor" fillOpacity={0.25} />
      <path
        d="M312 240c4 6 8 8 4 14-4 4-10 0-8-6 1-3 3-4 4-8z"
        fill="currentColor"
        fillOpacity={0.5}
      />
    </>
  );
}

function Toran() {
  const cx = 200;
  const cy = 124;
  // Marigold dots over the arch.
  const dots = Array.from({ length: 13 }, (_, i) => {
    const ang = Math.PI + (Math.PI * (i + 0.5)) / 13;
    return [r2(cx + 96 * Math.cos(ang)), r2(cy + 96 * Math.sin(ang))] as const;
  });
  // Mango-leaf pendants hanging from a swag.
  const pendants = Array.from({ length: 7 }, (_, i) => {
    const t = 0.1 + (0.8 * i) / 6;
    const u = 1 - t;
    const x = 142 * u ** 3 + 164 * 3 * u * u * t + 236 * 3 * u * t * t + 258 * t ** 3;
    const y = 126 * u ** 3 + 162 * 3 * u * u * t + 162 * 3 * u * t * t + 126 * t ** 3;
    return [r2(x), r2(y)] as const;
  });
  return (
    <>
      <path d="M116 258V124A84 84 0 0 1 284 124V258" />
      <path d="M142 258V124A58 58 0 0 1 258 124V258" opacity={0.7} />
      <path
        d="M142 258V124A58 58 0 0 1 258 124V258Z"
        fill="currentColor"
        fillOpacity={0.07}
        stroke="none"
      />
      {dots.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="4.5" fill="currentColor" fillOpacity={0.3} />
      ))}
      <path d="M142 126C164 164 236 164 258 126" />
      {pendants.map(([x, y], i) => (
        <path
          key={i}
          d={leaf(i === 3 ? 30 : 24, 7)}
          transform={`translate(${x} ${y}) rotate(180)`}
          fill="currentColor"
          fillOpacity={0.25}
        />
      ))}
      <path d="M96 258H304" opacity={0.6} />
      {/* rangoli at the threshold */}
      <g transform="translate(200 238)" opacity={0.85}>
        <circle r="3" fill="currentColor" stroke="none" />
        {Array.from({ length: 8 }, (_, i) => (
          <ellipse
            key={i}
            cx="0"
            cy="-10"
            rx="3.4"
            ry="7"
            transform={`rotate(${i * 45})`}
          />
        ))}
        <circle r="19" opacity={0.5} />
      </g>
      <path d="M320 258q12 12 28 0z" fill="currentColor" fillOpacity={0.25} />
      <path
        d="M334 240c4 6 8 8 4 14-4 4-10 0-8-6 1-3 3-4 4-8z"
        fill="currentColor"
        fillOpacity={0.5}
      />
    </>
  );
}

function Agni() {
  const dots = Array.from({ length: 7 }, (_, i) => {
    const ang = Math.PI * (1.12 + (0.76 * i) / 6);
    return [r2(200 + 116 * Math.cos(ang)), r2(214 + 116 * Math.sin(ang))] as const;
  });
  return (
    <>
      <path d="M104 254H296L280 228H120Z" fill="currentColor" fillOpacity={0.1} />
      <path d="M128 228H272L260 206H140Z" fill="currentColor" fillOpacity={0.14} />
      <path
        d="M200 78C214 118 246 136 246 172C246 196 228 208 200 208C172 208 154 196 154 172C154 136 186 118 200 78Z"
        fill="currentColor"
        fillOpacity={0.2}
      />
      <path
        d="M200 126C208 148 226 158 226 178C226 192 216 200 200 200C184 200 174 192 174 178C174 158 192 148 200 126Z"
        fill="currentColor"
        fillOpacity={0.28}
      />
      <path
        d="M200 160C204 170 212 174 212 184C212 190 207 194 200 194C193 194 188 190 188 184C188 174 196 170 200 160Z"
        fill="currentColor"
        stroke="none"
        opacity={0.7}
      />
      {dots.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="5" fill="currentColor" fillOpacity={0.35} />
      ))}
      <circle cx="110" cy="150" r="4" fill="currentColor" stroke="none" opacity={0.5} />
      <circle cx="292" cy="132" r="3" fill="currentColor" stroke="none" opacity={0.5} />
      <circle cx="268" cy="86" r="2.5" fill="currentColor" stroke="none" opacity={0.4} />
      <path d="M92 258H308" opacity={0.6} />
    </>
  );
}

function LotusSun() {
  const rays = Array.from({ length: 18 }, (_, i) => {
    const ang = (Math.PI * 2 * i) / 18;
    const r1 = 70;
    const r2_ = i % 2 === 0 ? 96 : 84;
    return [
      r2(200 + r1 * Math.cos(ang)),
      r2(160 + r1 * Math.sin(ang)),
      r2(200 + r2_ * Math.cos(ang)),
      r2(160 + r2_ * Math.sin(ang)),
    ] as const;
  });
  const petals = [
    [-62, 70],
    [62, 70],
    [-34, 86],
    [34, 86],
    [0, 98],
  ] as const;
  return (
    <>
      {rays.map(([x1, y1, x2, y2], i) => (
        <path key={i} d={`M${x1} ${y1}L${x2} ${y2}`} opacity={0.65} />
      ))}
      <circle cx="200" cy="160" r="54" fill="currentColor" fillOpacity={0.16} />
      <circle cx="200" cy="160" r="40" opacity={0.5} />
      {petals.map(([a, len]) => (
        <path
          key={a}
          d={`M0 0C-20 ${-len * 0.3} -18 ${-len * 0.75} 0 ${-len}C18 ${-len * 0.75} 20 ${-len * 0.3} 0 0Z`}
          transform={`translate(200 252) rotate(${a})`}
          fill="currentColor"
          fillOpacity={a === 0 ? 0.3 : 0.18}
        />
      ))}
      <path d="M84 258C124 246 156 268 200 258S276 246 316 258" opacity={0.7} />
      <path d="M120 272C150 266 170 278 200 272S250 266 280 272" opacity={0.4} />
    </>
  );
}

function Linga() {
  return (
    <>
      <path
        d="M150 56a28 28 0 1 0 20 46a22 22 0 1 1-20-46Z"
        fill="currentColor"
        fillOpacity={0.2}
      />
      <path
        d="M206 54c3 7 6 9 6 13a6 6 0 0 1-12 0c0-4 3-6 6-13z"
        fill="currentColor"
        fillOpacity={0.35}
      />
      <path
        d="M190 80c2 5 4 6 4 9a4 4 0 0 1-8 0c0-3 2-4 4-9z"
        fill="currentColor"
        fillOpacity={0.3}
      />
      <path
        d="M216 90c2 5 4 6 4 9a4 4 0 0 1-8 0c0-3 2-4 4-9z"
        fill="currentColor"
        fillOpacity={0.3}
      />
      <path
        d="M170 226V150C170 104 230 104 230 150V226Z"
        fill="currentColor"
        fillOpacity={0.14}
      />
      <path
        d="M173 148Q200 158 227 148M172 164Q200 174 228 164M171 180Q200 190 229 180"
        opacity={0.8}
      />
      <path
        d="M118 250H282C282 234 262 226 238 224H162C138 226 118 234 118 250Z"
        fill="currentColor"
        fillOpacity={0.1}
      />
      <path d="M262 232L304 240L298 252L274 250" />
      <path d="M312 258V124" />
      <path d="M298 140V114M326 140V114M312 124V94" />
      <path d="M298 140Q312 158 326 140" />
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          d={leaf(34, 11)}
          transform={`translate(84 232) rotate(${-34 + i * 34})`}
          fill="currentColor"
          fillOpacity={0.2}
        />
      ))}
      <path d="M84 232V250" />
      <path d="M92 258H308" opacity={0.6} />
    </>
  );
}

function Navgraha() {
  const cells: [number, number][] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells.push([c, r]);
  const rays = Array.from({ length: 12 }, (_, i) => {
    const ang = (Math.PI * 2 * i) / 12;
    return [
      r2(Math.cos(ang) * 17),
      r2(Math.sin(ang) * 17),
      r2(Math.cos(ang) * 25),
      r2(Math.sin(ang) * 25),
    ] as const;
  });
  return (
    <>
      {cells.map(([c, r], i) => {
        const x = 94 + c * 74;
        const y = 44 + r * 74;
        const center = c === 1 && r === 1;
        return (
          <g key={i} transform={`translate(${x} ${y})`}>
            <rect
              width="64"
              height="64"
              rx="6"
              fill="currentColor"
              fillOpacity={center ? 0.2 : 0.07}
            />
            <g transform="translate(32 32)">
              {center ? (
                <>
                  <circle r="13" fill="currentColor" fillOpacity={0.4} />
                  {rays.map(([x1, y1, x2, y2], k) => (
                    <path key={k} d={`M${x1} ${y1}L${x2} ${y2}`} opacity={0.7} />
                  ))}
                </>
              ) : (
                <>
                  <circle
                    r={i % 2 ? 14 : 11}
                    fill="currentColor"
                    fillOpacity={i % 2 ? 0.08 : 0.3}
                  />
                  {i % 3 === 0 ? (
                    <circle r="4" fill="currentColor" stroke="none" opacity={0.7} />
                  ) : null}
                </>
              )}
            </g>
          </g>
        );
      })}
    </>
  );
}

const scenes: Record<PujaMotif, () => ReactElement> = {
  kalash: Kalash,
  toran: Toran,
  agni: Agni,
  lotusSun: LotusSun,
  linga: Linga,
  navgraha: Navgraha,
};

export function PujaScene({ motif, title, ...props }: PujaSceneProps) {
  const Scene = scenes[motif];
  return (
    <svg
      viewBox="0 0 400 300"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...a11yProps(title)}
      {...props}
    >
      <Scene />
    </svg>
  );
}
