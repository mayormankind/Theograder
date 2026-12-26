declare module "nodemailer/lib/addressparser" {
  export interface ParsedAddress {
    address: string;
    name: string;
    group?: ParsedAddress[];
  }
  const addressParser: (input: string) => ParsedAddress[];
  export default addressParser;
}
