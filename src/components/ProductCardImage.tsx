import Image from "next/image"
import { getProductCardImagePresentation } from "@/lib/productImageFit"

/** A shared shelf and optical scale for catalog cards, product gallery, and cart items. */
export default function ProductCardImage({
  src,
  alt,
  sizes,
  plain = false,
  dark = false,
  priority = false,
  className = "",
}: {
  src: string
  alt: string
  sizes: string
  plain?: boolean
  dark?: boolean
  priority?: boolean
  className?: string
}) {
  const { bounds, canvas, height } = getProductCardImagePresentation(src)
  const [left, top, width, imageHeight] = bounds
  const ratio = width / imageHeight

  const outerBg = plain
    ? ""
    : dark
      ? "bg-[radial-gradient(circle_at_50%_45%,rgba(213,178,127,0.10)_0%,rgba(17,27,19,0)_72%)]"
      : "bg-[linear-gradient(180deg,#fff_0%,#fff_68%,#f7f4ee_100%)]"

  const wrapperClass = plain
    ? `absolute inset-[3%] flex items-center justify-center ${dark ? "" : "mix-blend-multiply"} ${className}`
    : `absolute bottom-[3%] sm:bottom-[4%] left-[2%] right-[2%] sm:left-[3.5%] sm:right-[3.5%] flex items-end justify-center transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:scale-100 motion-reduce:transition-none origin-bottom ${dark ? "" : "mix-blend-multiply"} ${className}`

  return (
    <div className={`absolute inset-0 overflow-hidden ${outerBg}`}>
      {!plain && (
        <div
          aria-hidden="true"
          className={
            dark
              ? "absolute bottom-[1.5%] sm:bottom-[2.5%] left-[14%] h-[5%] w-[72%] rounded-[50%] bg-[radial-gradient(ellipse,rgba(0,0,0,0.45)_0%,rgba(0,0,0,0.14)_50%,transparent_75%)]"
              : "absolute bottom-[1.5%] sm:bottom-[2.5%] left-[12%] sm:left-[14%] h-[5%] w-[76%] sm:w-[72%] rounded-[50%] bg-[radial-gradient(ellipse,rgba(111,91,59,0.15)_0%,rgba(111,91,59,0.05)_48%,transparent_72%)]"
          }
        />
      )}
      <div
        className={wrapperClass}
        style={plain ? { containerType: "size" } : { containerType: "size", height: `${height}%` }}
      >
        <div
          className="relative overflow-hidden"
          style={{
            aspectRatio: `${width} / ${imageHeight}`,
            height: `min(100cqh, calc(100cqw / ${ratio}))`,
          }}
        >
          <Image
            src={src}
            alt={alt}
            width={canvas[0]}
            height={canvas[1]}
            sizes={sizes}
            priority={priority}
            className="absolute object-contain"
            style={{
              maxWidth: "none",
              width: `${canvas[0] / width * 100}%`,
              height: `${canvas[1] / imageHeight * 100}%`,
              left: `${-left / width * 100}%`,
              top: `${-top / imageHeight * 100}%`,
            }}
          />
        </div>
      </div>
    </div>
  )
}
