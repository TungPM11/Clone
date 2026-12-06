"use client";

import { cn } from "cn";
import { useState } from "react";
import type { CatalogEntry } from "../lib/types";

const LOGO_PX = 24;

const frameClass =
  "flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background";

function firstLetter(name: string): string {
  const [first = "?"] = Array.from(name.trim());
  return first.toUpperCase();
}

function LogoImage({
  src,
  className,
  onError,
}: {
  src: string;
  className?: string;
  onError: () => void;
}) {
  return (
    // biome-ignore lint/performance/noImgElement: captured static SVGs, lazily loaded per row
    <img
      src={src}
      alt=""
      width={LOGO_PX}
      height={LOGO_PX}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("size-6 object-contain", className)}
      onError={onError}
    />
  );
}

/**
 * A catalog entry's logo in a bordered square. Two variants are switched by
 * theme (`dark: null` means the light one serves both); without a logo, or
 * when an image fails to load, the first letter of the name is shown.
 * Decorative: the entry's name is always next to it.
 */
export function PluginLogo({
  entry,
  className,
}: {
  entry: Pick<CatalogEntry, "name" | "logo">;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const { light, dark } = entry.logo;
  const onError = () => setFailed(true);

  if (failed || !(light || dark)) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          frameClass,
          "bg-muted font-medium text-muted-foreground text-sm",
          className,
        )}
      >
        {firstLetter(entry.name)}
      </div>
    );
  }

  return (
    <div aria-hidden="true" className={cn(frameClass, className)}>
      {light && dark && light !== dark ? (
        <>
          <LogoImage src={light} className="dark:hidden" onError={onError} />
          <LogoImage
            src={dark}
            className="hidden dark:block"
            onError={onError}
          />
        </>
      ) : (
        <LogoImage src={(light ?? dark) as string} onError={onError} />
      )}
    </div>
  );
}
