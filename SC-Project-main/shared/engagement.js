export const services = {
  implementation:"ISO/IEC 27001:2022 Implement and Certification",
  surveillance:"ISO/IEC 27001:2022 Surveillance",
  recertification:"ISO/IEC 27001:2022 Recertification"
};
export function engagementType(service,scope=""){
  for(const type of ["recertification","surveillance"])if(service===services[type])return type;
  if(/\bre[- ]?certification\b|ต่ออายุการรับรอง/i.test(scope))return "recertification";
  if(/\bsurveillance\b|ตรวจติดตามการรับรอง/i.test(scope))return "surveillance";
  return "implementation";
}
