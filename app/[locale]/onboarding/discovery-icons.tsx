import { Icon } from "@/app/studio-icon";
import type { OnboardingDiscoverySource } from "@/db/schema";

export function DiscoveryBrandIcon({
  source,
  className,
}: {
  source: OnboardingDiscoverySource;
  className?: string;
}) {
  switch (source) {
    case "youtube":
      return (
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" className={className}>
          <path
            fill="#FF0000"
            d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
          />
          <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" />
        </svg>
      );

    case "tiktok":
      return (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" className={className}>
          <path
            fill="#25F4EE"
            d="M16.1 2h-3.1v13.2a2.7 2.7 0 1 1-1.9-2.58V9.45a5.85 5.85 0 1 0 5 5.79V8.56a7.4 7.4 0 0 0 4.35 1.4V6.9A4.46 4.46 0 0 1 16.1 2Z"
            transform="translate(-0.7 -0.5)"
          />
          <path
            fill="#FE2C55"
            d="M16.1 2h-3.1v13.2a2.7 2.7 0 1 1-1.9-2.58V9.45a5.85 5.85 0 1 0 5 5.79V8.56a7.4 7.4 0 0 0 4.35 1.4V6.9A4.46 4.46 0 0 1 16.1 2Z"
            transform="translate(0.7 0.5)"
          />
          <path
            fill="#F1EFE7"
            d="M16.1 2h-3.1v13.2a2.7 2.7 0 1 1-1.9-2.58V9.45a5.85 5.85 0 1 0 5 5.79V8.56a7.4 7.4 0 0 0 4.35 1.4V6.9A4.46 4.46 0 0 1 16.1 2Z"
          />
        </svg>
      );

    case "instagram":
      return (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" className={className}>
          <defs>
            <linearGradient id="kisalora-ig-warm" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#FCAF45" />
              <stop offset="52%" stopColor="#F77737" />
              <stop offset="100%" stopColor="#E1306C" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="url(#kisalora-ig-warm)" />
          <rect x="6.5" y="6.5" width="11" height="11" rx="3.2" fill="none" stroke="#FFFFFF" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="2.7" fill="none" stroke="#FFFFFF" strokeWidth="1.8" />
          <circle cx="16.4" cy="7.6" r="1" fill="#FFFFFF" />
        </svg>
      );

    case "twitter_x":
      return (
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="#F1EFE7" className={className}>
          <path d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z" />
        </svg>
      );

    case "google_search":
      return (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" className={className}>
          <path
            fill="#4285F4"
            d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.07 7.94-2.86l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.1A12 12 0 0 0 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.33a7.2 7.2 0 0 1 0-4.66V6.57H1.28a12 12 0 0 0 0 10.86l4-3.1Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.57l4 3.1C6.23 6.86 8.88 4.75 12 4.75Z"
          />
        </svg>
      );

    case "product_hunt":
      return (
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" className={className}>
          <circle cx="12" cy="12" r="11" fill="#DA552F" />
          <path
            fill="#FFFFFF"
            d="M13.5 12.2h-2.9V8.7h2.9a1.75 1.75 0 1 1 0 3.5Zm0-5.5H8.5v10.6h2.1v-3.1h2.9a3.75 3.75 0 1 0 0-7.5Z"
          />
        </svg>
      );

    case "ai_community":
      return (
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="#93C6A4" className={className}>
          <path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.028C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
        </svg>
      );

    case "friend_referral":
      return <Icon name="users" size={16} className={className} />;

    case "blog_article":
      return <Icon name="book" size={16} className={className} />;

    case "other":
      return <Icon name="sparkles" size={16} className={className} />;
  }
}
