import { SVGProps } from "react";

export function CloudflareLogo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      <path
        d="M100 20C55.817 20 20 55.817 20 100c0 44.183 35.817 80 80 80s80-35.817 80-80c0-44.183-35.817-80-80-80z"
        fill="#F48120"
      />
      <path
        d="M140 95c-2.5 0-4.8.4-7 1.1-1.6-5.4-6.6-9.3-12.5-9.3-1.7 0-3.3.3-4.8.9-1.9-8.6-9.6-15-18.7-15-9.3 0-17.1 6.6-18.9 15.4-1.8-.7-3.7-1.1-5.7-1.1-8.8 0-16 7.2-16 16s7.2 16 16 16h56c7.7 0 14-6.3 14-14s-6.3-14-14-14z"
        fill="white"
      />
    </svg>
  );
}
