// Entorno de las pruebas de integración: SIEMPRE una base de PRUEBA (contenedor mobile-audit-int-db, puerto 5440).
process.env.DATABASE_URL = process.env.DATABASE_URL_INT || 'postgresql://mobile_audit:prueba_int@localhost:5440/mobile_audit_int';
process.env.JWT_SECRET = 'secreto-integracion';
process.env.AWS_PROFILE = process.env.AWS_PROFILE || 'mobile-audit';
process.env.AWS_PATH = process.env.AWS_PATH || 'C:\\Users\\jtorr\\AppData\\Local\\Programs\\Amazon\\AWSCLIV2\\aws.exe';
if (!/mobile_audit_int/.test(process.env.DATABASE_URL)) throw new Error('Las pruebas de integración solo corren contra la base de prueba');
