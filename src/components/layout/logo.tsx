import Image from "next/image";
import { cn } from "@/lib/utils";

const LOGO_SRC = "/hpt-logo.png";

interface LogoMarkProps {
  className?: string;
}

export function LogoMark({ className }: LogoMarkProps) {
  return (
    <Image
      alt=""
      aria-hidden="true"
      className={cn("h-6 w-auto shrink-0 dark:brightness-150", className)}
      height={418}
      priority
      src={LOGO_SRC}
      width={800}
    />
  );
}

interface LogoProps {
  className?: string;
}

export function Logo({ className }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center", className)}>
      <Image
        alt="HPT - knowing IT"
        className="h-11 w-auto dark:brightness-150"
        height={418}
        priority
        src={LOGO_SRC}
        width={800}
      />
    </span>
  );
}
