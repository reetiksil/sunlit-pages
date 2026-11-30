"use client";

import React from "react";
import { usePathname } from "next/navigation";

export default function RootTemplate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isReader = pathname.includes("/chapter/");

  return (
    <div key={pathname} className={isReader ? "route-fade-in" : "route-slide-in"}>
      {children}
    </div>
  );
}
