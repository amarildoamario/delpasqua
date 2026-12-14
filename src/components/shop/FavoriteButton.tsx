"use client";

import { Heart } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "next-intl";

export function FavoriteButton() {
  const [favorite, setFavorite] = useState(false);
  const t = useTranslations("Cart.commerce");
  return (
    <button type="button" aria-pressed={favorite} aria-label={t(favorite ? "favoriteRemove" : "favoriteAdd")}
      onClick={event => {
        event.preventDefault();
        event.stopPropagation();
        setFavorite(value => !value);
      }}
      className="absolute right-1 bottom-1 z-20 grid size-10 place-items-center rounded-full transition-transform hover:scale-110 active:scale-90">
      <Heart strokeWidth={1.5} className={favorite ? "size-4 fill-[#d29b46] text-[#d29b46]" : "size-4 text-[#967f68]"} />
    </button>
  );
}
