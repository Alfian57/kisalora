import { Information, informationMetadata } from "../site-information";

export function generateMetadata() {
  return informationMetadata("support");
}

export default function Page() {
  return <Information page="support" />;
}
