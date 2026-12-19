import { Information, informationMetadata } from "../site-information";

export function generateMetadata() {
  return informationMetadata("acceptable-use");
}

export default function Page() {
  return <Information page="acceptable-use" />;
}
