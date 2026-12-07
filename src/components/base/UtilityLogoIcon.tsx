import { utilityLogoSrc, type UtilityLogoId } from "../../data/UtilityLogos";

export default function UtilityLogoIcon({
  logo,
  className,
  alt = "",
}: {
  logo: UtilityLogoId;
  className?: string;
  alt?: string;
}) {
  return (
    <img
      className={`utilityLogoIcon${className ? ` ${className}` : ""}`}
      src={utilityLogoSrc(logo)}
      alt={alt}
      draggable={false}
      data-utility-logo={logo}
    />
  );
}
