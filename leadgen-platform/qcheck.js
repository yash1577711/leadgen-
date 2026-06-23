const MONGO_URI = 'mongodb://admin:ehEOdSumCa7cYh45iQY1zsF7Ic-Dv6zd@mongodb:27017/leadgen?authSource=admin';
const mongoose = require('/app/node_modules/mongoose');
mongoose.connect(MONGO_URI).then(async()=>{
  const Q = mongoose.connection.collection('whatsappqueues');
  const sent = await Q.find({status:'sent'}).sort({updatedAt:-1}).limit(5).toArray();
  console.log('RECENT SENT:');
  sent.forEach(d => {
    const msg = (d.message||'').substring(0,100);
    console.log('  phone=' + d.phone);
    console.log('  msg=' + msg);
    console.log('  ---');
  });
  const pend = await Q.find({status:'pending'}).sort({createdAt:-1}).limit(3).toArray();
  console.log('PENDING (newest 3):');
  pend.forEach(d => {
    const msg = (d.message||'').substring(0,100);
    console.log('  phone=' + d.phone);
    console.log('  msg=' + msg);
    console.log('  ---');
  });
  const S = mongoose.connection.collection('appsettings');
  const s = await S.findOne({key:'global'});
  const tmpl = ((s && s.waMessageTemplate) || 'NOT SET').substring(0, 120);
  console.log('CURRENT DB TEMPLATE: ' + tmpl);
  console.log('WA MODE: ' + (s && s.whatsappMode));
  await mongoose.disconnect();
  process.exit(0);
});
