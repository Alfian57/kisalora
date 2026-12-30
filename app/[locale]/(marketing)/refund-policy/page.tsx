import { Information, informationMetadata } from "../site-information";

export function generateMetadata() {
  return informationMetadata("refund-policy");
}

export default function Page() {
  return <Information page="refund-policy" />;
}
