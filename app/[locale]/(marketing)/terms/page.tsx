import { Information, informationMetadata } from "../site-information";

export function generateMetadata() {
  return informationMetadata("terms");
}

export default function Page() {
  return <Information page="terms" />;
}
