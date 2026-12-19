import { Information, informationMetadata } from "../site-information";

export function generateMetadata() {
  return informationMetadata("privacy");
}

export default function Page() {
  return <Information page="privacy" />;
}
