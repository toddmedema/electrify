import { utilityLogoSrc, type UtilityLogoId } from "../../data/UtilityLogos";

const filters = new Map<string, string>();

function logoTint(color: string) {
  const cached = filters.get(color);
  if (cached) return cached;
  // Map the original artwork's shadows, midtones and highlights to the seat color.
  const channels = ["R", "G", "B"].map((channel, index) => {
    const value = parseInt(color.slice(1 + index * 2, 3 + index * 2), 16) / 255;
    const table = [value * 0.24, value, 0.78 + value * 0.22];
    return `<feFunc${channel} type="table" tableValues="${table.map((n) => n.toFixed(3)).join(" ")}"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><filter id="tint" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/><feComponentTransfer>${channels.join("")}</feComponentTransfer></filter></svg>`;
  const filter = `url("data:image/svg+xml,${encodeURIComponent(svg)}#tint")`;
  filters.set(color, filter);
  return filter;
}

export default function UtilityLogoIcon({
  logo,
  className,
  color,
  alt = "",
}: {
  logo: UtilityLogoId;
  className?: string;
  color?: string;
  alt?: string;
}) {
  return (
    <img
      className={`utilityLogoIcon${className ? ` ${className}` : ""}`}
      src={utilityLogoSrc(logo)}
      alt={alt}
      draggable={false}
      data-utility-logo={logo}
      style={color ? { filter: logoTint(color) } : undefined}
    />
  );
}
