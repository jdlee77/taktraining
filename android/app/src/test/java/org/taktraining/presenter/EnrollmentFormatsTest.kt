package org.taktraining.presenter

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class EnrollmentFormatsTest {
    @Test fun `reads a TAK enrollment QR code`() {
        val code = EnrollmentCode.parse("tak://com.atakmap.app/enroll?host=tak.example.org&username=presenter&token=Abc%2B123")
        assertEquals(EnrollmentCode("tak.example.org", "presenter", "Abc+123", 8446), code)
    }

    @Test fun `accepts a port in the host and password instead of token`() {
        val code = EnrollmentCode.parse(" tak://com.atakmap.app/enroll?username=p&password=x&host=10.0.0.5:9446 ")
        assertEquals(EnrollmentCode("10.0.0.5", "p", "x", 9446), code)
    }

    @Test fun `rejects other QR codes`() {
        assertThrows(IllegalArgumentException::class.java) { EnrollmentCode.parse("https://example.org") }
        assertThrows(IllegalArgumentException::class.java) { EnrollmentCode.parse("tak://com.atakmap.app/enroll?host=h&username=u") }
    }

    @Test fun `reads required certificate fields from TAK Server's config`() {
        // The shape TAK Server 5.6 returns (JAXB-marshalled CertificateConfig).
        val xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <ns2:certificateConfig xmlns="http://bbn.com/marti/xml/config" xmlns:ns2="com.bbn.marti.config">
            <nameEntries><nameEntry name="O" value="TAK &amp; Co"/><nameEntry value="Demo" name="OU"/>
            <nameEntry name="C" value="US"/></nameEntries></ns2:certificateConfig>"""
        assertEquals(listOf("O" to "TAK & Co", "OU" to "Demo", "C" to "US"), requiredNameEntries(xml))
    }

    @Test fun `ignores CN in the config because it is always the username`() {
        assertEquals(listOf("O" to "TAK"), requiredNameEntries("""<nameEntry name="CN" value="x"/><nameEntry name="O" value="TAK"/>"""))
    }
}
