package mail

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestSignInFindsMatchesIndividualExtractors(t *testing.T) {
	cases := []struct {
		name     string
		subject  string
		text     string
		html     string
		codeMail bool
	}{
		{
			name:    "plain otp",
			subject: "Your verification code",
			text:    "Use code 482913 to sign in.",
		},
		{
			name:    "html confirm link button",
			subject: "Confirm your email address",
			html:    `<html><body><p>Welcome!</p><a href="https://example.com/confirm?t=abc">Confirm your email</a></body></html>`,
		},
		{
			name:    "plain text reset link on next line",
			subject: "Reset your password",
			text:    "To reset your password, click the link below:\n\nhttps://example.com/reset?k=xyz\n",
		},
		{
			name:    "newsletter with no https links",
			subject: "Weekly digest",
			html:    "<html><body>" + strings.Repeat("<p>Hello reader, check out our latest news and stories.</p>", 50) + "</body></html>",
		},
		{
			name:     "emphasized code in codeMail",
			subject:  "Security check",
			html:     `<html><body><p>Hello</p><div style="font-size:32px;font-weight:bold;letter-spacing:4px">739204</div></body></html>`,
			codeMail: true,
		},
		{
			name:     "primary button in codeMail",
			subject:  "Verify your account",
			html:     `<html><body><p>Please confirm your address</p><a href="https://auth.example.com/go" style="display:inline-block;padding:12px 24px;background:#0066ff;color:#fff;border-radius:6px">Continue</a></body></html>`,
			codeMail: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotCode, gotLink, gotKind := SignInFinds(tc.subject, tc.text, tc.html, tc.codeMail)
			wantCode := SignInCode(tc.subject, tc.text, tc.html)
			wantLink, wantKind := ActionLink(tc.subject, tc.text, tc.html)
			if tc.codeMail && wantCode == "" && wantLink == "" {
				if wantCode = EmphasizedCode(tc.subject, tc.text, tc.html); wantCode == "" {
					wantLink, wantKind = PrimaryButton(tc.subject, tc.text, tc.html)
				}
			}
			assert.Equal(t, wantCode, gotCode)
			assert.Equal(t, wantLink, gotLink)
			assert.Equal(t, wantKind, gotKind)
		})
	}
}
