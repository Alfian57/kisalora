import { Information, informationMetadata } from "../site-information";

export function generateMetadata() {
  return informationMetadata("about");
}

export default function Page() {
  return <Information page="about" />;
}
